const fs = require('fs');
const path = require('path');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function readJsonIfExists(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (e) {}
  return null;
}

class Reporter {
  constructor(reportsDir = null) {
    this.reportsDir = reportsDir || path.join(__dirname, '..', 'reports');
    if (!fs.existsSync(this.reportsDir)) {
      fs.mkdirSync(this.reportsDir, { recursive: true });
    }
  }

  generateReport(testResults, totalDurationSec, opts = {}) {
    const summaryName = opts.summaryName || 'summary.json';
    const htmlName = opts.htmlName || 'report.html';

    const summary = {
      timestamp: new Date().toISOString(),
      durationSeconds: String(totalDurationSec),
      total: testResults.length,
      passed: testResults.filter(r => r.status === 'PASS').length,
      failed: testResults.filter(r => r.status === 'FAIL').length,
      anomaliesDetected: testResults.filter(r => r.anomalyDetected).length,
      scenarios: testResults
    };

    const jsonPath = path.join(this.reportsDir, summaryName);
    fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');

    const apiResults = readJsonIfExists(path.join(this.reportsDir, 'api_results.json'));
    const benchmarkData = readJsonIfExists(path.join(this.reportsDir, 'benchmark_summary.json'));

    const htmlContent = this.buildHtmlReport(summary, apiResults, benchmarkData);
    const htmlPath = path.join(this.reportsDir, htmlName);
    fs.writeFileSync(htmlPath, htmlContent, 'utf8');

    return { jsonPath, htmlPath, summary };
  }

  buildHtmlReport(summary, apiResults = null, benchmarkData = null) {
    const scenarioCards = summary.scenarios.map(s => {
      const badgeClass = s.status === 'PASS' ? 'badge-pass' : 'badge-fail';
      const anomalyBadge = s.anomalyDetected
        ? '<span class="badge badge-bug">Anomalie détectée</span>'
        : '';

      const logsHtml = (s.logs || []).map(l => {
        const det = l.details ? ` <span class="log-detail">(${escapeHtml(l.details)})</span>` : '';
        return `<div class="log-line"><span class="log-cat">[${escapeHtml(l.category)}]</span> ${escapeHtml(l.message)}${det}</div>`;
      }).join('');

      const shotList = Array.isArray(s.screenshots) && s.screenshots.length > 0
        ? s.screenshots
        : (s.screenshot ? [s.screenshot] : []);

      const screenshotHtml = shotList.length > 0
        ? `<div class="shots-wrap"><div class="section-label">Captures Playwright (${shotList.length}) :</div><div class="shots-grid">${
            shotList.map(src => `<a href="${escapeHtml(src)}" target="_blank"><img src="${escapeHtml(src)}" alt="Capture ${escapeHtml(s.id)}" /></a>`).join('')
          }</div></div>`
        : '';

      const anomalyBox = s.anomalyDetails
        ? `<div class="anomaly-box"><strong>Constat :</strong> ${escapeHtml(s.anomalyDetails)}</div>`
        : '';

      const dur = s.durationSec !== undefined ? `${s.durationSec}s` : `${((s.durationMs || 0) / 1000).toFixed(2)}s`;

      return `
        <article class="card">
          <div class="card-head">
            <div>
              <div class="cat">${escapeHtml(s.category || 'E2E')}</div>
              <h3>${escapeHtml(s.title || s.name)}</h3>
            </div>
            <div class="badges">
              <span class="badge ${badgeClass}">${escapeHtml(s.status)}</span>
              ${anomalyBadge}
            </div>
          </div>
          ${anomalyBox}
          <div class="logs-box">${logsHtml || '<div class="log-empty">Aucun log</div>'}</div>
          ${screenshotHtml}
          <div class="card-foot">Durée : ${escapeHtml(dur)}</div>
        </article>
      `;
    }).join('');

    const apiSection = apiResults ? `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Tests API & Sécurité HTTP (tests/api.test.js)</h2>
            <p class="muted">Dernière exécution : ${escapeHtml(new Date(apiResults.timestamp).toLocaleString('fr-FR'))} • ${escapeHtml(apiResults.passed)}/${escapeHtml(apiResults.totalChecks)} OK (${escapeHtml(apiResults.durationSeconds)}s)</p>
          </div>
        </div>
        ${Array.isArray(apiResults.anomalies) && apiResults.anomalies.length > 0 ? `
          <div class="anomaly-box" style="margin-bottom:14px;">
            <strong>Anomalies API relevées (${apiResults.anomalies.length}) :</strong>
            <ul class="clean-list">
              ${apiResults.anomalies.map(a => `<li>${escapeHtml(a)}</li>`).join('')}
            </ul>
          </div>
        ` : ''}
        <div class="table-wrap">
          <table>
            <thead><tr><th>Contrôle</th><th>Statut</th></tr></thead>
            <tbody>
              ${(apiResults.checks || []).map(c => `
                <tr>
                  <td>${escapeHtml(c.name)}${c.error ? ` <span style="color:var(--red);">(${escapeHtml(c.error)})</span>` : ''}</td>
                  <td><span class="badge ${c.status === 'PASS' ? 'badge-pass' : 'badge-fail'}">${escapeHtml(c.status)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    ` : '';

    const benchmarkMeasuredAt = Array.isArray(benchmarkData) && benchmarkData.length > 0 && benchmarkData[0]?.measuredAt
      ? `Dernière exécution : ${escapeHtml(new Date(benchmarkData[0].measuredAt).toLocaleString('fr-FR'))} • `
      : '';

    const benchmarkSection = Array.isArray(benchmarkData) && benchmarkData.length > 0 ? `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Temps de chargement mesurés (benchmark.js)</h2>
            <p class="muted">${benchmarkMeasuredAt}Mesures Navigation Timing sur les pages principales Ozeroute</p>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Page</th>
                <th>URL</th>
                <th>TTFB (ms)</th>
                <th>DOM Interactive (ms)</th>
                <th>DOM Loaded (ms)</th>
                <th>Total (ms)</th>
              </tr>
            </thead>
            <tbody>
              ${benchmarkData.map(m => `
                <tr>
                  <td>${escapeHtml(m.target)}</td>
                  <td class="mono">${escapeHtml(m.url)}</td>
                  <td class="mono">${escapeHtml(m.ttfb)}</td>
                  <td class="mono">${escapeHtml(m.domInteractive)}</td>
                  <td class="mono">${escapeHtml(m.domContentLoaded)}</td>
                  <td class="mono"><strong>${escapeHtml(m.totalLoadTimeMs)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    ` : '';

    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Ozeroute - Rapport de Tests QA Playwright</title>
  <style>
    :root {
      --bg: #0b1120;
      --card: #111827;
      --panel: #0f172a;
      --border: #1e293b;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --green: #10b981;
      --red: #f43f5e;
      --amber: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px;
      background: var(--bg);
      color: var(--text);
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      line-height: 1.5;
    }
    .container { max-width: 1280px; margin: 0 auto; }
    header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      border-bottom: 1px solid var(--border);
      padding-bottom: 20px;
      margin-bottom: 24px;
    }
    .tag {
      display: inline-block;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 700;
      border-radius: 6px;
      background: rgba(56, 189, 248, 0.15);
      color: var(--accent);
      border: 1px solid rgba(56, 189, 248, 0.35);
    }
    h1 { margin: 8px 0 4px; font-size: 26px; color: #fff; }
    h2 { margin: 0 0 4px; font-size: 18px; color: #fff; }
    h3 { margin: 4px 0 0; font-size: 15px; color: #fff; line-height: 1.35; }
    .muted { margin: 0; font-size: 13px; color: var(--muted); }
    .meta-box {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 16px;
      text-align: right;
      font-size: 13px;
    }
    .kpis {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 14px;
      margin-bottom: 26px;
    }
    .kpi {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); font-weight: 700; }
    .kpi-val { font-size: 28px; font-weight: 800; margin-top: 4px; color: #fff; }
    .kpi-pass .kpi-val { color: var(--green); }
    .kpi-fail .kpi-val { color: var(--red); }
    .kpi-bug .kpi-val { color: var(--amber); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(520px, 1fr));
      gap: 18px;
      margin-bottom: 28px;
    }
    .card, .panel {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px;
      min-width: 0;
    }
    .panel { margin-bottom: 22px; }
    .card-head, .panel-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      border-bottom: 1px solid var(--border);
      padding-bottom: 12px;
      margin-bottom: 12px;
    }
    .cat { font-size: 11px; font-family: ui-monospace, Consolas, monospace; color: var(--accent); text-transform: uppercase; font-weight: 700; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0; }
    .badge {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 800;
      color: #fff;
    }
    .badge-pass { background: #059669; }
    .badge-fail { background: #e11d48; }
    .badge-bug { background: var(--amber); color: #0f172a; }
    .anomaly-box {
      background: rgba(245, 158, 11, 0.1);
      border: 1px solid rgba(245, 158, 11, 0.35);
      color: #fde68a;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 12.5px;
      margin-bottom: 12px;
    }
    .logs-box {
      background: #020617;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      max-height: 175px;
      overflow-y: auto;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 11.5px;
    }
    .log-line { padding: 2px 0; color: #cbd5e1; overflow-wrap: anywhere; word-break: break-word; }
    .log-cat { color: var(--accent); font-weight: 700; }
    .log-detail { color: var(--muted); }
    .log-empty { color: var(--muted); }
    .shots-wrap { margin-top: 12px; }
    .section-label { font-size: 11px; text-transform: uppercase; color: var(--muted); font-weight: 700; margin-bottom: 6px; }
    .shots-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .shots-grid img {
      width: 100%;
      max-height: 240px;
      object-fit: contain;
      background: #020617;
      border: 1px solid var(--border);
      border-radius: 8px;
      display: block;
    }
    .card-foot { margin-top: 10px; text-align: right; font-size: 11.5px; font-family: ui-monospace, Consolas, monospace; color: var(--muted); }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-size: 11.5px; text-transform: uppercase; }
    .mono { font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
    .clean-list { margin: 6px 0 0 18px; padding: 0; }
    footer { text-align: center; color: var(--muted); font-size: 12px; border-top: 1px solid var(--border); padding-top: 18px; margin-top: 10px; }
    @media (max-width: 640px) {
      body { padding: 14px; }
      .grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <span class="tag">OZEROUTE QA</span>
        <h1>Rapport de Tests Automatisés Playwright</h1>
        <p class="muted">Transferts Aéroport, Excursions, Mise à disposition, Mon Trajet, Mobile &amp; API</p>
      </div>
      <div class="meta-box">
        <div class="muted" style="font-size:11px;text-transform:uppercase;">Dernière exécution E2E</div>
        <div><strong>${escapeHtml(new Date(summary.timestamp).toLocaleString('fr-FR'))}</strong></div>
        <div style="color:var(--green);font-weight:700;">Durée totale : ${escapeHtml(summary.durationSeconds)}s</div>
      </div>
    </header>

    <section class="kpis">
      <div class="kpi"><div class="kpi-label">Scénarios E2E</div><div class="kpi-val">${escapeHtml(summary.total)}</div></div>
      <div class="kpi kpi-pass"><div class="kpi-label">Validés</div><div class="kpi-val">${escapeHtml(summary.passed)}</div></div>
      <div class="kpi kpi-fail"><div class="kpi-label">Échecs</div><div class="kpi-val">${escapeHtml(summary.failed)}</div></div>
      <div class="kpi kpi-bug"><div class="kpi-label">Anomalies signalées</div><div class="kpi-val">${escapeHtml(summary.anomaliesDetected)}</div></div>
    </section>

    <section class="grid">${scenarioCards}</section>
    ${apiSection}
    ${benchmarkSection}

    <footer>Tests E2E Playwright &amp; API • Projet Stage Ozeroute / REM4U</footer>
  </div>
</body>
</html>`;
  }
}

module.exports = Reporter;
