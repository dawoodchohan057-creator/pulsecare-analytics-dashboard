/* PulseCare — Hospital Patient Admissions & Outcomes Analytics (2025)
 * Zero-setup, offline-capable EDA Dashboard powered by Plotly.js
 */
(() => {
  "use strict";

  const MONTH_ORDER = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const REQUIRED_COLUMNS = [
    "patient_id", "admission_date", "month", "city", "department",
    "admission_type", "insurance_type", "gender", "age", "outcome",
    "severity_score", "length_of_stay", "lab_tests", "medication_cost",
    "total_billing", "bmi", "systolic_bp", "heart_rate", "satisfaction"
  ];

  const PALETTE = [
    "#0f766e", // teal
    "#4f46e5", // indigo
    "#0284c7", // sky
    "#d97706", // amber
    "#e11d48", // rose
    "#7c3aed", // violet
    "#059669", // emerald
    "#475569", // slate
    "#db2777", // pink
    "#0891b2", // cyan
    "#ca8a04", // yellow-gold
    "#2563eb", // blue
    "#64748b"  // muted slate
  ];

  const ADMISSION_COLORS = {
    "Emergency": "#e11d48",
    "Urgent": "#d97706",
    "Elective": "#0f766e",
    "Transfer": "#4f46e5"
  };

  const OUTCOME_COLORS = {
    "Recovered": "#059669",
    "Improved": "#0284c7",
    "Readmitted": "#d97706",
    "Transferred": "#7c3aed",
    "Critical": "#e11d48"
  };

  const NUMERIC_FEATURES = [
    "age", "severity_score", "length_of_stay", "lab_tests",
    "medication_cost", "total_billing", "bmi", "systolic_bp",
    "heart_rate", "satisfaction"
  ];

  const TABLE_COLUMNS = [
    { key: "patient_id", label: "ID" },
    { key: "admission_date", label: "Date" },
    { key: "city", label: "City" },
    { key: "department", label: "Department" },
    { key: "admission_type", label: "Admission" },
    { key: "insurance_type", label: "Insurance" },
    { key: "gender", label: "Gender" },
    { key: "age", label: "Age" },
    { key: "outcome", label: "Outcome" },
    { key: "severity_score", label: "Severity" },
    { key: "length_of_stay", label: "LOS (d)" },
    { key: "total_billing", label: "Billing ($)" },
    { key: "bmi", label: "BMI" },
    { key: "satisfaction", label: "Rating" }
  ];

  const PAGE_SIZE = 20;

  // App state
  const state = {
    rawCsvText: "",
    rawFilename: "hospital_patients_raw_2025.csv",
    rawRows: [],
    cleanRows: [],
    filteredRows: [],
    cleaningReport: null,
    activeTab: "charts",
    theme: "light",
    sortKey: "admission_date",
    sortDir: "desc",
    currentPage: 1,
    renderedOnce: false
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // ===== RFC-4180 CSV PARSER =====
  function parseCSV(text) {
    const cleanText = String(text || "").replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < cleanText.length; i++) {
      const ch = cleanText[i];
      const next = cleanText[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\n") {
          row.push(field);
          if (row.some((cell) => cell.trim() !== "")) rows.push(row);
          row = [];
          field = "";
        } else if (ch === "\r") {
          // ignore CR; handled by LF
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
    }

    if (rows.length === 0) return { headers: [], records: [] };
    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const records = rows.slice(1).map((vals) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = vals[idx] !== undefined ? String(vals[idx]) : "";
      });
      return obj;
    });
    return { headers, records };
  }

  function toCSV(records, columns) {
    const cols = columns || (records[0] ? Object.keys(records[0]) : []);
    const escapeCell = (v) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headerLine = cols.map(escapeCell).join(",");
    const bodyLines = records.map((r) => cols.map((c) => escapeCell(r[c])).join(","));
    return [headerLine, ...bodyLines].join("\r\n");
  }

  function downloadText(filename, content, mime = "text/csv;charset=utf-8;") {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ===== MATH HELPERS =====
  function mean(arr) {
    if (!arr.length) return 0;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
  }

  function pearson(x, y) {
    const n = x.length;
    if (n < 2) return 0;
    const mx = mean(x);
    const my = mean(y);
    let num = 0, dx2 = 0, dy2 = 0;
    for (let i = 0; i < n; i++) {
      const dx = x[i] - mx;
      const dy = y[i] - my;
      num += dx * dy;
      dx2 += dx * dx;
      dy2 += dy * dy;
    }
    const denom = Math.sqrt(dx2 * dy2);
    return denom === 0 ? 0 : num / denom;
  }

  function toTitleCase(str) {
    return str
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function isMissingToken(v) {
    if (v === null || v === undefined) return true;
    const t = String(v).trim().toLowerCase();
    return t === "" || t === "na" || t === "n/a" || t === "null" || t === "none" || t === "nan" || t === "-";
  }

  function parseNumeric(v) {
    if (isMissingToken(v)) return NaN;
    const n = Number(String(v).replace(/[$,%\s]/g, ""));
    return Number.isFinite(n) ? n : NaN;
  }

  // ===== REAL DATA CLEANING ENGINE =====
  function cleanDataset(rawRecords) {
    const log = [];
    const changes = [];
    const missingByCol = {};
    const cols = rawRecords[0] ? Object.keys(rawRecords[0]) : [];

    cols.forEach((c) => {
      let count = 0;
      rawRecords.forEach((r) => { if (isMissingToken(r[c])) count++; });
      if (count > 0) missingByCol[c] = count;
    });

    // Step 1: Trim whitespace & standardize categorical labels
    const labelCols = ["city", "region", "department", "admission_type", "insurance_type", "gender", "outcome"];
    let labelFixed = 0;
    const normalized = rawRecords.map((r) => {
      const copy = { ...r };
      labelCols.forEach((c) => {
        if (!(c in copy) || isMissingToken(copy[c])) return;
        const orig = copy[c];
        let cleaned = toTitleCase(orig);
        if (c === "region" && cleaned.toLowerCase() === "ict") cleaned = "ICT";
        if (c === "region" && cleaned.toLowerCase() === "kp") cleaned = "KP";
        if (c === "insurance_type" && cleaned.toLowerCase() === "self-pay") cleaned = "Self-Pay";
        if (cleaned !== orig) {
          labelFixed++;
          if (changes.length < 30) {
            changes.push({
              patient_id: copy.patient_id || "—",
              column: c,
              issue: "Whitespace / Casing",
              before: JSON.stringify(orig),
              after: cleaned
            });
          }
        }
        copy[c] = cleaned;
      });
      return copy;
    });

    log.push({
      step: "1",
      column: "city, department, gender, etc.",
      issue: "Inconsistent Casing / Whitespace",
      count: labelFixed,
      strategy: "Trimmed spaces and normalized to consistent Title Case."
    });

    // Step 2: Deduplicate rows (by patient_id + admission_date)
    const seen = new Set();
    const deduped = [];
    let dupCount = 0;
    normalized.forEach((r) => {
      const key = `${(r.patient_id || "").trim()}|${(r.admission_date || "").trim()}`;
      if (seen.has(key)) {
        dupCount++;
        if (changes.length < 30) {
          changes.push({
            patient_id: r.patient_id || "—",
            column: "entire row",
            issue: "Duplicate Record",
            before: key,
            after: "Removed"
          });
        }
      } else {
        seen.add(key);
        deduped.push(r);
      }
    });

    log.push({
      step: "2",
      column: "patient_id + admission_date",
      issue: "Duplicate Records",
      count: dupCount,
      strategy: "Kept first occurrence and dropped exact duplicate rows."
    });

    // Step 3: Impute missing categorical values (mode)
    let missCatFixed = 0;
    labelCols.forEach((c) => {
      if (!(c in (deduped[0] || {}))) return;
      const freq = {};
      deduped.forEach((r) => {
        if (!isMissingToken(r[c])) freq[r[c]] = (freq[r[c]] || 0) + 1;
      });
      const modeVal = Object.entries(freq).sort((a, b) => b[1] - a[1])[0]?.[0] || "Unknown";
      let fixedHere = 0;
      deduped.forEach((r) => {
        if (isMissingToken(r[c])) {
          if (changes.length < 30) {
            changes.push({
              patient_id: r.patient_id || "—",
              column: c,
              issue: "Missing Category",
              before: r[c] === "" ? "(blank)" : r[c],
              after: modeVal
            });
          }
          r[c] = modeVal;
          fixedHere++;
          missCatFixed++;
        }
      });
      if (fixedHere > 0) {
        log.push({
          step: "3",
          column: c,
          issue: "Missing Categorical Value",
          count: fixedHere,
          strategy: `Imputed with column mode ("${modeVal}").`
        });
      }
    });

    // Step 4: Detect & fix impossible numeric outliers, compute clean medians, impute missing numerics
    const validRanges = {
      age: [0, 110, 0],
      severity_score: [1, 10, 1],
      length_of_stay: [1, 60, 0],
      lab_tests: [0, 100, 0],
      medication_cost: [0, 100000, 2],
      total_billing: [100, 250000, 2],
      bmi: [10, 60, 1],
      systolic_bp: [60, 250, 0],
      heart_rate: [35, 220, 0],
      insurance_coverage_pct: [0, 100, 1],
      satisfaction: [1, 5, 1]
    };

    let outlierFixed = 0;
    let missNumFixed = 0;

    Object.entries(validRanges).forEach(([col, [minOk, maxOk, decimals]]) => {
      if (!(col in (deduped[0] || {}))) return;
      const validNums = [];
      deduped.forEach((r) => {
        const n = parseNumeric(r[col]);
        if (Number.isFinite(n) && n >= minOk && n <= maxOk) validNums.push(n);
      });
      const medVal = validNums.length ? Number(median(validNums).toFixed(decimals)) : 0;

      let missColCount = 0;
      let outColCount = 0;
      deduped.forEach((r) => {
        const raw = r[col];
        const n = parseNumeric(raw);
        if (!Number.isFinite(n)) {
          if (changes.length < 30) {
            changes.push({
              patient_id: r.patient_id || "—",
              column: col,
              issue: "Missing Numeric",
              before: isMissingToken(raw) ? "(blank)" : String(raw),
              after: String(medVal)
            });
          }
          r[col] = medVal;
          missColCount++;
          missNumFixed++;
        } else if (n < minOk || n > maxOk) {
          if (changes.length < 30) {
            changes.push({
              patient_id: r.patient_id || "—",
              column: col,
              issue: "Out-of-Range Outlier",
              before: String(raw),
              after: String(medVal)
            });
          }
          r[col] = medVal;
          outColCount++;
          outlierFixed++;
        } else {
          r[col] = Number(n.toFixed(decimals));
        }
      });

      if (missColCount > 0) {
        log.push({
          step: "4",
          column: col,
          issue: "Missing Numeric Value",
          count: missColCount,
          strategy: `Imputed with median (${medVal}).`
        });
      }
      if (outColCount > 0) {
        log.push({
          step: "5",
          column: col,
          issue: "Impossible Outlier",
          count: outColCount,
          strategy: `Values outside [${minOk}, ${maxOk}] replaced with median (${medVal}).`
        });
      }
    });

    // Step 6: Normalize month label from admission_date if missing
    deduped.forEach((r) => {
      if (isMissingToken(r.month) && r.admission_date) {
        const m = parseInt(String(r.admission_date).split("-")[1], 10);
        if (m >= 1 && m <= 12) r.month = MONTH_ORDER[m - 1];
      }
    });

    const totalMissingFixed = missCatFixed + missNumFixed;
    return {
      cleanRows: deduped,
      report: {
        rawRowCount: rawRecords.length,
        cleanRowCount: deduped.length,
        duplicatesRemoved: dupCount,
        missingFixed: totalMissingFixed,
        labelsStandardized: labelFixed,
        outliersFixed: outlierFixed,
        missingByCol,
        log,
        changes
      }
    };
  }

  // ===== FILTER CONTROLS =====
  function populateSelect(id, values) {
    const sel = $(id);
    sel.innerHTML = "";
    values.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      sel.appendChild(opt);
    });
  }

  function getSelectedValues(id) {
    return Array.from($(id).selectedOptions).map((o) => o.value);
  }

  function initFilterOptions() {
    const uniq = (key) => [...new Set(state.cleanRows.map((r) => r[key]).filter(Boolean))].sort();
    populateSelect("filterDepartment", uniq("department"));
    populateSelect("filterCity", uniq("city"));
    populateSelect("filterAdmissionType", uniq("admission_type"));
    populateSelect("filterInsuranceType", uniq("insurance_type"));
    populateSelect("filterOutcome", uniq("outcome"));
    populateSelect("filterGender", uniq("gender"));

    const ages = state.cleanRows.map((r) => r.age);
    const bills = state.cleanRows.map((r) => r.total_billing);
    $("ageMin").value = Math.floor(Math.min(...ages));
    $("ageMax").value = Math.ceil(Math.max(...ages));
    $("billMin").value = Math.floor(Math.min(...bills));
    $("billMax").value = Math.ceil(Math.max(...bills));
    updateSelectedCounts();
  }

  function updateSelectedCounts() {
    const pairs = [
      ["filterDepartment", "countDepartment"],
      ["filterCity", "countCity"],
      ["filterAdmissionType", "countAdmissionType"],
      ["filterInsuranceType", "countInsuranceType"],
      ["filterOutcome", "countOutcome"],
      ["filterGender", "countGender"]
    ];
    pairs.forEach(([selId, badgeId]) => {
      const n = getSelectedValues(selId).length;
      $(badgeId).textContent = n ? `${n} selected` : "";
    });
  }

  function applyFilters() {
    updateSelectedCounts();
    const query = $("searchInput").value.trim().toLowerCase();
    const depts = new Set(getSelectedValues("filterDepartment"));
    const cities = new Set(getSelectedValues("filterCity"));
    const adms = new Set(getSelectedValues("filterAdmissionType"));
    const ins = new Set(getSelectedValues("filterInsuranceType"));
    const outcomes = new Set(getSelectedValues("filterOutcome"));
    const genders = new Set(getSelectedValues("filterGender"));

    const ageMin = $("ageMin").value === "" ? -Infinity : Number($("ageMin").value);
    const ageMax = $("ageMax").value === "" ? Infinity : Number($("ageMax").value);
    const billMin = $("billMin").value === "" ? -Infinity : Number($("billMin").value);
    const billMax = $("billMax").value === "" ? Infinity : Number($("billMax").value);

    state.filteredRows = state.cleanRows.filter((r) => {
      if (depts.size && !depts.has(r.department)) return false;
      if (cities.size && !cities.has(r.city)) return false;
      if (adms.size && !adms.has(r.admission_type)) return false;
      if (ins.size && !ins.has(r.insurance_type)) return false;
      if (outcomes.size && !outcomes.has(r.outcome)) return false;
      if (genders.size && !genders.has(r.gender)) return false;
      if (r.age < ageMin || r.age > ageMax) return false;
      if (r.total_billing < billMin || r.total_billing > billMax) return false;
      if (query) {
        const hay = Object.values(r).join(" ").toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    state.currentPage = 1;
    updateKPIs();
    if (state.activeTab === "charts") renderAllCharts();
    else if (state.activeTab === "table") renderDataTable();
    else renderCleaningReport();
  }

  function resetFilters() {
    $("searchInput").value = "";
    ["filterDepartment", "filterCity", "filterAdmissionType", "filterInsuranceType", "filterOutcome", "filterGender"]
      .forEach((id) => {
        Array.from($(id).options).forEach((o) => { o.selected = false; });
      });
    initFilterOptions();
    applyFilters();
    showToast("Filters reset to default.");
  }

  // ===== KPI CARDS =====
  function fmtMoneyShort(v) {
    if (v >= 1000) return `$${(v / 1000).toFixed(1)}k`;
    return `$${Math.round(v)}`;
  }

  function updateKPIs() {
    const rows = state.filteredRows;
    const total = rows.length;
    $("activeFilterBadge").textContent = `Showing ${total} / ${state.cleanRows.length} records`;

    if (!total) {
      $("kpiTotal").textContent = "0";
      $("kpiTotalSub").textContent = `of ${state.cleanRows.length} cleaned`;
      $("kpiCities").textContent = "0";
      $("kpiCitiesSub").textContent = "0 departments";
      $("kpiAge").textContent = "—";
      $("kpiAgeSub").textContent = "no matching rows";
      $("kpiEmergency").textContent = "0.0%";
      $("kpiEmergencySub").textContent = "0 cases";
      $("kpiReadmit").textContent = "0.0%";
      $("kpiReadmitSub").textContent = "0 readmissions";
      $("kpiBilling").textContent = "$0";
      $("kpiBillingSub").textContent = "avg stay 0d";
      return;
    }

    const cities = new Set(rows.map((r) => r.city)).size;
    const depts = new Set(rows.map((r) => r.department)).size;
    const ages = rows.map((r) => r.age);
    const avgAge = mean(ages);
    const medAge = median(ages);
    const emergCount = rows.filter((r) => r.admission_type === "Emergency").length;
    const readmitCount = rows.filter((r) => r.outcome === "Readmitted").length;
    const avgBill = mean(rows.map((r) => r.total_billing));
    const avgStay = mean(rows.map((r) => r.length_of_stay));

    $("kpiTotal").textContent = total.toLocaleString();
    $("kpiTotalSub").textContent = `of ${state.cleanRows.length} cleaned`;
    $("kpiCities").textContent = cities;
    $("kpiCitiesSub").textContent = `${depts} ${depts === 1 ? "department" : "departments"}`;
    $("kpiAge").textContent = `${avgAge.toFixed(1)}`;
    $("kpiAgeSub").textContent = `yrs • median ${medAge.toFixed(0)}`;
    $("kpiEmergency").textContent = `${((emergCount / total) * 100).toFixed(1)}%`;
    $("kpiEmergencySub").textContent = `${emergCount} emergency ${emergCount === 1 ? "case" : "cases"}`;
    $("kpiReadmit").textContent = `${((readmitCount / total) * 100).toFixed(1)}%`;
    $("kpiReadmitSub").textContent = `${readmitCount} readmitted`;
    $("kpiBilling").textContent = fmtMoneyShort(avgBill);
    $("kpiBillingSub").textContent = `avg stay ${avgStay.toFixed(1)} ${avgStay.toFixed(1) === "1.0" ? "day" : "days"}`;
  }

  // ===== PLOTLY THEME BASE =====
  function getThemeColors() {
    const dark = state.theme === "dark";
    return {
      paper: "rgba(0,0,0,0)",
      plot: "rgba(0,0,0,0)",
      text: dark ? "#e2e8f0" : "#1e293b",
      muted: dark ? "#94a3b8" : "#64748b",
      grid: dark ? "#1e293b" : "#e9eef5",
      line: dark ? "#334155" : "#cbd5e1"
    };
  }

  function baseLayout(overrides = {}) {
    const t = getThemeColors();
    return {
      paper_bgcolor: t.paper,
      plot_bgcolor: t.plot,
      font: {
        family: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif",
        size: 11.5,
        color: t.text
      },
      margin: { t: 18, r: 16, b: 48, l: 54 },
      hoverlabel: {
        bgcolor: state.theme === "dark" ? "#0f172a" : "#ffffff",
        bordercolor: t.line,
        font: { color: t.text, size: 12 }
      },
      xaxis: {
        gridcolor: t.grid,
        zerolinecolor: t.grid,
        linecolor: t.line,
        tickfont: { size: 11, color: t.muted },
        title: { font: { size: 11.5, color: t.text } }
      },
      yaxis: {
        gridcolor: t.grid,
        zerolinecolor: t.grid,
        linecolor: t.line,
        tickfont: { size: 11, color: t.muted },
        title: { font: { size: 11.5, color: t.text } }
      },
      ...overrides
    };
  }

  const PLOT_CONFIG = {
    responsive: true,
    displayModeBar: "hover",
    displaylogo: false,
    modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"]
  };

  function countBy(rows, key) {
    const map = {};
    rows.forEach((r) => { map[r[key]] = (map[r[key]] || 0) + 1; });
    return map;
  }

  // ===== RENDER ALL 12 CHARTS =====
  function renderAllCharts() {
    const rows = state.filteredRows;
    const isEmpty = rows.length === 0;
    $("chartsEmptyState").hidden = !isEmpty;
    $("chartsGrid").style.display = isEmpty ? "none" : "grid";
    if (isEmpty) return;

    const t = getThemeColors();

    // 1. Donut Chart: Admissions by Department
    const deptCounts = Object.entries(countBy(rows, "department")).sort((a, b) => b[1] - a[1]);
    Plotly.react("chartPie", [{
      type: "pie",
      hole: 0.48,
      labels: deptCounts.map((d) => d[0]),
      values: deptCounts.map((d) => d[1]),
      marker: { colors: PALETTE, line: { color: state.theme === "dark" ? "#111827" : "#ffffff", width: 2 } },
      textinfo: "percent",
      textposition: "inside",
      hovertemplate: "<b>%{label}</b><br>Admissions: %{value} (%{percent})<extra></extra>"
    }], baseLayout({
      margin: { t: 12, r: 10, b: 12, l: 10 },
      showlegend: true,
      legend: { orientation: "v", x: 1.0, y: 0.5, font: { size: 10.5 } }
    }), PLOT_CONFIG);

    // 2. Histogram: Age Distribution of Patients (with mean line)
    const ages = rows.map((r) => r.age);
    const avgAge = mean(ages);
    Plotly.react("chartHist", [{
      type: "histogram",
      x: ages,
      nbinsx: 16,
      marker: {
        color: "#0f766e",
        line: { color: state.theme === "dark" ? "#111827" : "#ffffff", width: 1 }
      },
      hovertemplate: "Age %{x}<br>Patients: %{y}<extra></extra>"
    }], baseLayout({
      margin: { t: 34, r: 16, b: 48, l: 54 },
      bargap: 0.05,
      xaxis: { ...baseLayout().xaxis, title: { text: "Age (years)" } },
      yaxis: { ...baseLayout().yaxis, title: { text: "Patient Count" } },
      shapes: [{
        type: "line",
        x0: avgAge, x1: avgAge,
        y0: 0, y1: 1, yref: "paper",
        line: { color: "#e11d48", width: 2, dash: "dash" }
      }],
      annotations: [{
        x: avgAge, y: 1.03, yanchor: "bottom", yref: "paper",
        text: `Mean: ${avgAge.toFixed(1)}`,
        showarrow: false,
        font: { size: 10.5, color: "#e11d48", weight: "bold" }
      }]
    }), PLOT_CONFIG);

    // 3. Line Chart: Monthly Admission Trend (2025)
    const monthCounts = MONTH_ORDER.map((m) => rows.filter((r) => r.month === m).length);
    const peakVal = Math.max(...monthCounts);
    const peakIdx = monthCounts.indexOf(peakVal);
    Plotly.react("chartLine", [{
      type: "scatter",
      mode: "lines+markers",
      x: MONTH_ORDER,
      y: monthCounts,
      line: { color: "#4f46e5", width: 2.8, shape: "spline" },
      marker: {
        size: MONTH_ORDER.map((_, i) => i === peakIdx ? 10 : 6),
        color: MONTH_ORDER.map((_, i) => i === peakIdx ? "#e11d48" : "#4f46e5"),
        line: { color: "#ffffff", width: 1.5 }
      },
      fill: "tozeroy",
      fillcolor: state.theme === "dark" ? "rgba(79,70,229,0.22)" : "rgba(79,70,229,0.10)",
      hovertemplate: "<b>%{x} 2025</b><br>Admissions: %{y}<extra></extra>"
    }], baseLayout({
      xaxis: { ...baseLayout().xaxis, title: { text: "Month" } },
      yaxis: { ...baseLayout().yaxis, title: { text: "Admissions" } },
      annotations: peakVal > 0 ? [{
        x: MONTH_ORDER[peakIdx],
        y: peakVal,
        text: `Peak (${peakVal})`,
        ay: -24,
        showarrow: true,
        arrowhead: 2,
        arrowcolor: "#e11d48",
        font: { size: 10.5, color: "#e11d48" }
      }] : []
    }), PLOT_CONFIG);

    // 4. Horizontal Bar Chart: Top 12 Cities by Admissions
    const cityCounts = Object.entries(countBy(rows, "city"))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .reverse();
    Plotly.react("chartBar", [{
      type: "bar",
      orientation: "h",
      y: cityCounts.map((c) => c[0]),
      x: cityCounts.map((c) => c[1]),
      text: cityCounts.map((c) => c[1]),
      textposition: "outside",
      marker: {
        color: cityCounts.map((_, i) => {
          const ratio = cityCounts.length > 1 ? i / (cityCounts.length - 1) : 1;
          return ratio > 0.72 ? "#0f766e" : ratio > 0.35 ? "#0284c7" : "#64748b";
        }),
        cornerradius: 4
      },
      hovertemplate: "<b>%{y}</b><br>Admissions: %{x}<extra></extra>"
    }], baseLayout({
      margin: { t: 12, r: 34, b: 44, l: 92 },
      xaxis: { ...baseLayout().xaxis, title: { text: "Admissions" } },
      yaxis: { ...baseLayout().yaxis, automargin: true }
    }), PLOT_CONFIG);

    // 5. Scatter Plot: Length of Stay vs Total Billing (colored by Admission Type)
    const admGroups = ["Emergency", "Urgent", "Elective", "Transfer"];
    const scatterTraces = admGroups.map((adm) => {
      const sub = rows.filter((r) => r.admission_type === adm);
      return {
        type: "scatter",
        mode: "markers",
        name: adm,
        x: sub.map((r) => r.length_of_stay),
        y: sub.map((r) => r.total_billing),
        text: sub.map((r) => `${r.patient_id} • ${r.department} • ${r.city}`),
        marker: {
          size: 7,
          opacity: 0.72,
          color: ADMISSION_COLORS[adm],
          line: { color: state.theme === "dark" ? "#0b1120" : "#ffffff", width: 0.6 }
        },
        hovertemplate: "<b>%{text}</b><br>Stay: %{x} days<br>Billing: $%{y:,.0f}<extra>" + adm + "</extra>"
      };
    }).filter((tr) => tr.x.length > 0);
    Plotly.react("chartScatter", scatterTraces, baseLayout({
      margin: { t: 16, r: 16, b: 58, l: 64 },
      xaxis: { ...baseLayout().xaxis, title: { text: "Length of Stay (days)" } },
      yaxis: { ...baseLayout().yaxis, title: { text: "Total Billing ($)" } },
      legend: { orientation: "h", x: 0.5, xanchor: "center", y: -0.24, font: { size: 10.5 } }
    }), PLOT_CONFIG);

    // 6. Box Plot: Billing Amount by Department
    const deptsOrdered = deptCounts.map((d) => d[0]);
    const boxTraces = deptsOrdered.map((d, idx) => ({
      type: "box",
      name: d.length > 13 ? d.slice(0, 12) + "…" : d,
      y: rows.filter((r) => r.department === d).map((r) => r.total_billing),
      marker: { color: PALETTE[idx % PALETTE.length], size: 4 },
      line: { width: 1.5 },
      boxmean: false,
      hovertemplate: `<b>${d}</b><br>Billing: $%{y:,.0f}<extra></extra>`
    }));
    Plotly.react("chartBox", boxTraces, baseLayout({
      showlegend: false,
      margin: { t: 14, r: 14, b: 68, l: 64 },
      xaxis: { ...baseLayout().xaxis, tickangle: -28 },
      yaxis: { ...baseLayout().yaxis, title: { text: "Total Billing ($)" } }
    }), PLOT_CONFIG);

    // 7. Heatmap: Clinical & Financial Correlation Matrix
    const zMatrix = [];
    const textMatrix = [];
    NUMERIC_FEATURES.forEach((f1) => {
      const xVals = rows.map((r) => r[f1]);
      const rowZ = [];
      const rowText = [];
      NUMERIC_FEATURES.forEach((f2) => {
        const yVals = rows.map((r) => r[f2]);
        const corr = pearson(xVals, yVals);
        rowZ.push(Number(corr.toFixed(2)));
        rowText.push(corr.toFixed(2));
      });
      zMatrix.push(rowZ);
      textMatrix.push(rowText);
    });
    const prettyLabels = NUMERIC_FEATURES.map((f) => f.replace(/_/g, " "));
    Plotly.react("chartHeatmap", [{
      type: "heatmap",
      x: prettyLabels,
      y: prettyLabels,
      z: zMatrix,
      zmin: -1,
      zmax: 1,
      colorscale: [
        [0.0, "#b91c1c"],
        [0.25, "#f59e0b"],
        [0.5, state.theme === "dark" ? "#1e293b" : "#f8fafc"],
        [0.75, "#0d9488"],
        [1.0, "#1e3a8a"]
      ],
      text: textMatrix,
      texttemplate: "%{text}",
      textfont: { size: 11 },
      hovertemplate: "<b>%{y}</b> vs <b>%{x}</b><br>r = %{z:.2f}<extra></extra>"
    }], baseLayout({
      margin: { t: 18, r: 20, b: 92, l: 120 },
      xaxis: { ...baseLayout().xaxis, tickangle: -30, showgrid: false },
      yaxis: { ...baseLayout().yaxis, autorange: "reversed", showgrid: false }
    }), PLOT_CONFIG);

    // 8. Stacked Area Chart: Monthly Admissions by Admission Type
    const areaTraces = admGroups.map((adm) => ({
      type: "scatter",
      mode: "lines",
      name: adm,
      stackgroup: "one",
      x: MONTH_ORDER,
      y: MONTH_ORDER.map((m) => rows.filter((r) => r.month === m && r.admission_type === adm).length),
      line: { width: 1.5, color: ADMISSION_COLORS[adm] },
      hovertemplate: "<b>%{x}</b> • " + adm + ": %{y}<extra></extra>"
    }));
    Plotly.react("chartArea", areaTraces, baseLayout({
      margin: { t: 16, r: 16, b: 60, l: 50 },
      xaxis: { ...baseLayout().xaxis, title: { text: "Month" } },
      yaxis: { ...baseLayout().yaxis, title: { text: "Admissions" } },
      legend: { orientation: "h", x: 0.5, xanchor: "center", y: -0.26, font: { size: 10.5 } }
    }), PLOT_CONFIG);

    // 9. Count Plot: Frequency of Patient Outcomes
    const outcomeCounts = Object.entries(countBy(rows, "outcome")).sort((a, b) => b[1] - a[1]);
    const maxOutcomeCount = Math.max(...outcomeCounts.map((o) => o[1]));
    Plotly.react("chartCount", [{
      type: "bar",
      x: outcomeCounts.map((o) => o[0]),
      y: outcomeCounts.map((o) => o[1]),
      text: outcomeCounts.map((o) => o[1]),
      textposition: "outside",
      cliponaxis: false,
      marker: {
        color: outcomeCounts.map((o) => OUTCOME_COLORS[o[0]] || "#64748b"),
        cornerradius: 5
      },
      hovertemplate: "<b>%{x}</b><br>Patients: %{y}<extra></extra>"
    }], baseLayout({
      margin: { t: 30, r: 16, b: 48, l: 50 },
      xaxis: { ...baseLayout().xaxis, title: { text: "Patient Outcome" } },
      yaxis: { ...baseLayout().yaxis, title: { text: "Count" }, range: [0, Math.ceil(maxOutcomeCount * 1.18)] }
    }), PLOT_CONFIG);

    // 10. Violin Plot: Age Distribution by Outcome
    const outcomeOrder = ["Recovered", "Improved", "Readmitted", "Transferred", "Critical"];
    const violinTraces = outcomeOrder.map((out) => {
      const vals = rows.filter((r) => r.outcome === out).map((r) => r.age);
      return {
        type: "violin",
        name: out,
        y: vals,
        box: { visible: true },
        meanline: { visible: true },
        line: { color: OUTCOME_COLORS[out] || "#475569", width: 1.5 },
        fillcolor: (OUTCOME_COLORS[out] || "#475569") + "33",
        points: false,
        hovertemplate: `<b>${out}</b><br>Age: %{y}<extra></extra>`
      };
    }).filter((tr) => tr.y.length >= 2);
    Plotly.react("chartViolin", violinTraces, baseLayout({
      showlegend: false,
      margin: { t: 16, r: 14, b: 56, l: 50 },
      xaxis: { ...baseLayout().xaxis, title: { text: "Outcome" } },
      yaxis: { ...baseLayout().yaxis, title: { text: "Age (years)" } }
    }), PLOT_CONFIG);

    // 11. Bubble Chart: BMI vs Total Billing (size = Severity Score)
    const bubbleTraces = deptsOrdered.map((d, idx) => {
      const sub = rows.filter((r) => r.department === d);
      return {
        type: "scatter",
        mode: "markers",
        name: d,
        x: sub.map((r) => r.bmi),
        y: sub.map((r) => r.total_billing),
        text: sub.map((r) => `${r.patient_id} • Sev: ${r.severity_score}`),
        marker: {
          size: sub.map((r) => 6 + r.severity_score * 2.2),
          color: PALETTE[idx % PALETTE.length],
          opacity: 0.65,
          line: { color: state.theme === "dark" ? "#0b1120" : "#ffffff", width: 0.8 }
        },
        hovertemplate: "<b>%{text}</b><br>BMI: %{x}<br>Billing: $%{y:,.0f}<extra>" + d + "</extra>"
      };
    });
    Plotly.react("chartBubble", bubbleTraces, baseLayout({
      margin: { t: 16, r: 14, b: 78, l: 64 },
      xaxis: { ...baseLayout().xaxis, title: { text: "BMI" } },
      yaxis: { ...baseLayout().yaxis, title: { text: "Total Billing ($)" } },
      legend: { orientation: "h", x: 0.5, xanchor: "center", y: -0.30, font: { size: 9.8 } }
    }), PLOT_CONFIG);

    // 12. Bonus Benchmark Bar: Readmission Rate (%) by Department
    const overallReadmit = (rows.filter((r) => r.outcome === "Readmitted").length / rows.length) * 100;
    const deptReadmit = deptsOrdered.map((d) => {
      const sub = rows.filter((r) => r.department === d);
      const rc = sub.filter((r) => r.outcome === "Readmitted").length;
      return { dept: d, rate: sub.length ? (rc / sub.length) * 100 : 0, count: rc, total: sub.length };
    }).sort((a, b) => a.rate - b.rate);

    Plotly.react("chartReadmitBench", [{
      type: "bar",
      orientation: "h",
      y: deptReadmit.map((d) => d.dept),
      x: deptReadmit.map((d) => Number(d.rate.toFixed(1))),
      text: deptReadmit.map((d) => `${d.rate.toFixed(1)}% (${d.count}/${d.total})`),
      textposition: "outside",
      cliponaxis: false,
      marker: {
        color: deptReadmit.map((d) => d.rate >= overallReadmit ? "#e11d48" : "#059669"),
        cornerradius: 5
      },
      hovertemplate: "<b>%{y}</b><br>Readmission Rate: %{x:.1f}%<extra></extra>"
    }], baseLayout({
      margin: { t: 40, r: 105, b: 46, l: 132 },
      xaxis: {
        ...baseLayout().xaxis,
        title: { text: "Readmission Rate (%)" },
        range: [0, Math.max(36, Math.ceil(Math.max(...deptReadmit.map((d) => d.rate)) * 1.28))]
      },
      yaxis: { ...baseLayout().yaxis, automargin: true },
      shapes: [{
        type: "line",
        layer: "below",
        x0: overallReadmit, x1: overallReadmit,
        y0: -0.5, y1: deptReadmit.length - 0.5,
        line: { color: t.muted, width: 2, dash: "dash" }
      }],
      annotations: [{
        x: overallReadmit, y: 1.03, yanchor: "bottom", yref: "paper",
        text: `Overall Avg: ${overallReadmit.toFixed(1)}%`,
        showarrow: false,
        font: { size: 11, color: t.text, weight: "bold" }
      }]
    }), PLOT_CONFIG);

    state.renderedOnce = true;
  }

  // ===== DATA TABLE =====
  function badgeClass(col, val) {
    if (col === "outcome") {
      if (val === "Recovered") return "pill pill-green";
      if (val === "Improved") return "pill pill-sky";
      if (val === "Readmitted") return "pill pill-amber";
      if (val === "Transferred") return "pill pill-violet";
      return "pill pill-rose";
    }
    if (col === "admission_type") {
      if (val === "Emergency") return "pill pill-rose";
      if (val === "Urgent") return "pill pill-amber";
      if (val === "Elective") return "pill pill-green";
      return "pill pill-violet";
    }
    return "";
  }

  function renderDataTable() {
    const rows = [...state.filteredRows];
    const key = state.sortKey;
    const mult = state.sortDir === "asc" ? 1 : -1;

    rows.sort((a, b) => {
      const av = a[key], bv = b[key];
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * mult;
      return String(av).localeCompare(String(bv)) * mult;
    });

    const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    if (state.currentPage > totalPages) state.currentPage = totalPages;
    const start = (state.currentPage - 1) * PAGE_SIZE;
    const slice = rows.slice(start, start + PAGE_SIZE);

    $("tableSummary").textContent = `Showing ${rows.length ? start + 1 : 0}–${Math.min(start + PAGE_SIZE, rows.length)} of ${rows.length} filtered records. Click any header to sort.`;
    $("pageInfo").textContent = `Page ${state.currentPage} of ${totalPages}`;
    $("prevPageBtn").disabled = state.currentPage <= 1;
    $("nextPageBtn").disabled = state.currentPage >= totalPages;

    // Header
    const headTr = document.createElement("tr");
    TABLE_COLUMNS.forEach((col) => {
      const th = document.createElement("th");
      th.className = "sortable";
      const arrow = state.sortKey === col.key ? (state.sortDir === "asc" ? " ▲" : " ▼") : "";
      th.textContent = col.label + arrow;
      th.addEventListener("click", () => {
        if (state.sortKey === col.key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else { state.sortKey = col.key; state.sortDir = "asc"; }
        renderDataTable();
      });
      headTr.appendChild(th);
    });
    const thead = $("dataTableHead");
    thead.innerHTML = "";
    thead.appendChild(headTr);

    // Body
    const tbody = $("dataTableBody");
    tbody.innerHTML = "";
    if (!slice.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = TABLE_COLUMNS.length;
      td.style.textAlign = "center";
      td.style.padding = "28px";
      td.textContent = "No records match the current filters.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    slice.forEach((r) => {
      const tr = document.createElement("tr");
      TABLE_COLUMNS.forEach((col) => {
        const td = document.createElement("td");
        const val = r[col.key];
        const cls = badgeClass(col.key, val);
        if (cls) {
          const span = document.createElement("span");
          span.className = cls;
          span.textContent = val;
          td.appendChild(span);
        } else if (col.key === "total_billing") {
          td.textContent = "$" + Number(val).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        } else {
          td.textContent = val;
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  // ===== CLEANING REPORT =====
  function renderCleaningReport() {
    const rep = state.cleaningReport;
    if (!rep) return;

    $("cleanRawRows").textContent = rep.rawRowCount;
    $("cleanFinalRows").textContent = rep.cleanRowCount;
    $("cleanDupCount").textContent = rep.duplicatesRemoved;
    $("cleanMissCount").textContent = rep.missingFixed;
    $("cleanLabelCount").textContent = rep.labelsStandardized;
    $("cleanOutlierCount").textContent = rep.outliersFixed;

    // Missing values bar chart
    const missEntries = Object.entries(rep.missingByCol).sort((a, b) => a[1] - b[1]);
    if (missEntries.length) {
      Plotly.react("chartMissing", [{
        type: "bar",
        orientation: "h",
        y: missEntries.map((m) => m[0]),
        x: missEntries.map((m) => m[1]),
        text: missEntries.map((m) => m[1]),
        textposition: "outside",
        marker: { color: "#d97706", cornerradius: 5 },
        hovertemplate: "<b>%{y}</b>: %{x} missing<extra></extra>"
      }], baseLayout({
        margin: { t: 16, r: 36, b: 44, l: 112 },
        xaxis: { ...baseLayout().xaxis, title: { text: "Missing Cells Found" } },
        yaxis: { ...baseLayout().yaxis, automargin: true }
      }), PLOT_CONFIG);
    } else {
      Plotly.react("chartMissing", [], baseLayout({
        annotations: [{ text: "No missing values detected!", showarrow: false, font: { size: 13 } }]
      }), PLOT_CONFIG);
    }

    // Actions summary bar chart
    const actLabels = ["Labels Standardized", "Missing Imputed", "Duplicates Removed", "Outliers Fixed"];
    const actValues = [rep.labelsStandardized, rep.missingFixed, rep.duplicatesRemoved, rep.outliersFixed];
    const maxAct = Math.max(1, ...actValues);
    const actColors = ["#4f46e5", "#d97706", "#e11d48", "#0284c7"];
    Plotly.react("chartCleanActions", [{
      type: "bar",
      x: actLabels,
      y: actValues,
      text: actValues,
      textposition: "outside",
      cliponaxis: false,
      marker: { color: actColors, cornerradius: 5 },
      hovertemplate: "<b>%{x}</b>: %{y}<extra></extra>"
    }], baseLayout({
      margin: { t: 30, r: 16, b: 56, l: 50 },
      yaxis: { ...baseLayout().yaxis, title: { text: "Cells / Rows" }, range: [0, Math.ceil(maxAct * 1.18)] }
    }), PLOT_CONFIG);

    // Log table
    const logBody = $("cleaningLogBody");
    logBody.innerHTML = "";
    rep.log.forEach((entry) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>Step ${entry.step}</strong></td>
        <td><code>${entry.column}</code></td>
        <td><span class="pill pill-sky">${entry.issue}</span></td>
        <td><strong>${entry.count}</strong></td>
        <td>${entry.strategy}</td>
      `;
      logBody.appendChild(tr);
    });

    // Changes preview table
    const chBody = $("cleaningChangesBody");
    chBody.innerHTML = "";
    const preview = rep.changes.slice(0, 25);
    if (!preview.length) {
      chBody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:22px;">Dataset was already completely clean!</td></tr>`;
    } else {
      preview.forEach((ch) => {
        const tr = document.createElement("tr");
        const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (m) => ({
          "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
        }[m]));
        tr.innerHTML = `
          <td><strong>${escapeHtml(ch.patient_id)}</strong></td>
          <td><code>${escapeHtml(ch.column)}</code></td>
          <td>${escapeHtml(ch.issue)}</td>
          <td><span class="diff-raw">${escapeHtml(ch.before)}</span></td>
          <td><span class="diff-clean">${escapeHtml(ch.after)}</span></td>
        `;
        chBody.appendChild(tr);
      });
    }
  }

  // ===== LOAD DATASET =====
  function loadCsvText(csvText, filename, isUserUpload = false) {
    const { headers, records } = parseCSV(csvText);
    if (!records.length) {
      showToast("CSV file appears empty.");
      return;
    }

    const missingCols = REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
    if (missingCols.length > 0) {
      showToast(`Missing required columns: ${missingCols.slice(0, 3).join(", ")}${missingCols.length > 3 ? "…" : ""}`);
      return;
    }

    state.rawCsvText = csvText;
    state.rawFilename = filename;
    state.rawRows = records;
    const result = cleanDataset(records);
    state.cleanRows = result.cleanRows;
    state.cleaningReport = result.report;

    $("datasetSourceNote").textContent = `Loaded: ${filename}${isUserUpload ? " (custom)" : " (demo data)"}`;
    initFilterOptions();
    applyFilters();

    if (isUserUpload) {
      showToast(`Loaded & cleaned ${state.cleanRows.length} rows from ${filename}!`);
    }
  }

  // ===== EVENTS =====
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `tab-${tabName}`);
    });

    if (tabName === "charts") {
      renderAllCharts();
      setTimeout(() => resizeVisiblePlots(), 50);
    } else if (tabName === "table") {
      renderDataTable();
    } else {
      renderCleaningReport();
      setTimeout(() => resizeVisiblePlots(), 50);
    }
  }

  function resizeVisiblePlots() {
    document.querySelectorAll(".tab-panel.active .chart-plot").forEach((el) => {
      if (el.data) Plotly.Plots.resize(el);
    });
  }

  function toggleTheme() {
    state.theme = state.theme === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    $("themeIcon").textContent = state.theme === "dark" ? "☀️" : "🌙";
    localStorage.setItem("pulsecare-theme", state.theme);
    if (state.activeTab === "charts") renderAllCharts();
    else if (state.activeTab === "cleaning") renderCleaningReport();
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Filters
    let searchTimer;
    $("searchInput").addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applyFilters, 180);
    });
    ["filterDepartment", "filterCity", "filterAdmissionType", "filterInsuranceType", "filterOutcome", "filterGender"]
      .forEach((id) => $(id).addEventListener("change", applyFilters));
    ["ageMin", "ageMax", "billMin", "billMax"]
      .forEach((id) => $(id).addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(applyFilters, 220);
      }));

    $("resetFiltersBtn").addEventListener("click", resetFilters);

    // Exports
    const exportFiltered = () => {
      if (!state.filteredRows.length) return showToast("No rows to export.");
      downloadText("pulsecare_filtered_2025.csv", toCSV(state.filteredRows));
      showToast(`Exported ${state.filteredRows.length} filtered rows.`);
    };
    $("exportCsvBtn").addEventListener("click", exportFiltered);
    $("tableExportBtn").addEventListener("click", exportFiltered);
    $("downloadCleanBtn").addEventListener("click", () => {
      downloadText("hospital_patients_clean_2025.csv", toCSV(state.cleanRows));
      showToast(`Downloaded ${state.cleanRows.length} cleaned rows.`);
    });
    $("downloadRawBtn").addEventListener("click", () => {
      downloadText(state.rawFilename || "raw_data.csv", state.rawCsvText);
      showToast("Downloaded raw CSV.");
    });

    // Custom CSV upload
    $("csvUploadInput").addEventListener("change", (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => loadCsvText(String(reader.result || ""), file.name, true);
      reader.readAsText(file);
      ev.target.value = "";
    });

    // Pagination
    $("prevPageBtn").addEventListener("click", () => {
      if (state.currentPage > 1) { state.currentPage--; renderDataTable(); }
    });
    $("nextPageBtn").addEventListener("click", () => {
      const totalPages = Math.max(1, Math.ceil(state.filteredRows.length / PAGE_SIZE));
      if (state.currentPage < totalPages) { state.currentPage++; renderDataTable(); }
    });

    // Theme
    $("themeToggleBtn").addEventListener("click", toggleTheme);

    // Mobile sidebar
    $("openSidebarBtn").addEventListener("click", () => $("sidebar").classList.add("open"));
    $("closeSidebarBtn").addEventListener("click", () => $("sidebar").classList.remove("open"));

    // Window resize
    let resizeTimer;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeVisiblePlots, 150);
    });
  }

  // ===== INIT =====
  function init() {
    const savedTheme = localStorage.getItem("pulsecare-theme");
    if (savedTheme === "dark") {
      state.theme = "dark";
      document.documentElement.setAttribute("data-theme", "dark");
      $("themeIcon").textContent = "☀️";
    }

    bindEvents();

    if (window.RAW_CSV_DATASET && window.RAW_CSV_DATASET.csvText) {
      loadCsvText(window.RAW_CSV_DATASET.csvText, window.RAW_CSV_DATASET.filename, false);
    } else {
      showToast("Embedded dataset not found. Please upload a CSV file.");
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
