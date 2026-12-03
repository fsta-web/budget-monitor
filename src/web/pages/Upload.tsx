import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type ExcelJS from 'exceljs';
import { api, ApiError, qs } from '../api';
import { useApp, yearOptions } from '../state';
import { buildTemplate, parseWorkbook, type ParsedSheet } from '../../shared/xlsx';
import type { UploadPlan, WorkProgram } from '../../shared/types';
import { usd2 } from '../format';
import { Icon } from '../components/Icon';

async function loadExcel(): Promise<typeof ExcelJS> {
  const mod = (await import('exceljs')) as unknown as { default?: typeof ExcelJS } & typeof ExcelJS;
  return mod.default ?? mod;
}

const fmt = (v: string | number | null) => (v == null || v === '' ? '(blank)' : typeof v === 'number' ? usd2(v) : v);
const loose = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function UploadPage() {
  const { me, meta, year, canEdit } = useApp();
  const editable = meta.departments.filter((d) => canEdit(d.id));
  const ownDept = me.departmentId ?? editable[0]?.id ?? meta.departments[0].id;

  // ----- download -----
  const [dlYear, setDlYear] = useState(year);
  const [dlDept, setDlDept] = useState<number>(ownDept);
  const [dlBusy, setDlBusy] = useState(false);
  const [dlError, setDlError] = useState('');
  const download = async () => {
    setDlBusy(true); setDlError('');
    try {
      const [Excel, programs] = await Promise.all([loadExcel(), api.get<WorkProgram[]>('/api/work-programs' + qs({ year: dlYear, departmentId: dlDept }))]);
      const dept = meta.departments.find((d) => d.id === dlDept)!;
      const wb = buildTemplate(Excel, { year: dlYear, department: dept.name, programs });
      const buf = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `Budget ${meta.field.name} ${dept.name} ${dlYear}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setDlError((e as Error).message);
    } finally { setDlBusy(false); }
  };

  // ----- upload -----
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedSheet | null>(null);
  const [parseError, setParseError] = useState('');
  const [upYear, setUpYear] = useState(year);
  const [upDept, setUpDept] = useState<number>(ownDept);
  const [deptNote, setDeptNote] = useState('');
  const [addNew, setAddNew] = useState(false);
  const [plan, setPlan] = useState<UploadPlan | null>(null);
  const [existing, setExisting] = useState<WorkProgram[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<UploadPlan | null>(null);

  useEffect(() => { setPlan(null); }, [upYear, upDept, addNew]);

  const onFile = async (f: File | undefined) => {
    setParsed(null); setPlan(null); setDone(null); setParseError(''); setError(''); setDeptNote('');
    if (!f) return;
    setFileName(f.name);
    if (!/\.xlsx$/i.test(f.name)) return setParseError('Please choose an Excel file saved as .xlsx');
    try {
      const Excel = await loadExcel();
      const wb = new Excel.Workbook();
      await wb.xlsx.load(await f.arrayBuffer());
      const p = parseWorkbook(wb);
      setParsed(p);
      if (p.year) setUpYear(p.year);
      if (p.department) {
        const d = meta.departments.find((x) => loose(x.name) === loose(p.department!));
        if (d) setUpDept(d.id);
        else setDeptNote(`The file says department "${p.department}", which is not on the web. Choose the department below.`);
      }
    } catch (e) {
      setParseError((e as Error).message || 'Could not read this file');
    }
  };

  const check = async () => {
    if (!parsed) return;
    setBusy(true); setError(''); setDone(null);
    try {
      const body = { year: upYear, departmentId: upDept, addNew, rows: parsed.rows };
      const [p, ex] = await Promise.all([
        api.post<UploadPlan>('/api/upload/preview', body),
        api.get<WorkProgram[]>('/api/work-programs' + qs({ year: upYear, departmentId: upDept })),
      ]);
      setPlan(p); setExisting(ex);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not check the file');
    } finally { setBusy(false); }
  };

  const apply = async () => {
    if (!parsed || !plan) return;
    setBusy(true); setError('');
    try {
      const r = await api.post<UploadPlan>('/api/upload/apply', { year: upYear, departmentId: upDept, addNew, rows: parsed.rows });
      setDone(r); setPlan(null); setParsed(null); setFileName('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not apply the upload');
    } finally { setBusy(false); }
  };

  const suggestion = (name: string) => existing.find((w) => loose(w.name) === loose(name))?.name;
  const deptName = meta.departments.find((d) => d.id === upDept)?.name;
  const nothingToDo = plan && plan.matched.length + plan.created.length === 0;

  return (
    <div className="page">
      <header className="page-head"><div><h1>Upload spreadsheet</h1><p className="muted">Mass entry for RKAP, WP&amp;B, prognosis and monthly realization.</p></div></header>

      <section className="card">
        <h2><Icon name="download" /> 1. Download the template</h2>
        <p className="muted">The file comes filled with the work programs that are on the web, so the names match exactly.</p>
        <div className="row wrap gap end-items">
          <label className="field inline"><span>Year</span>
            <select value={dlYear} onChange={(e) => setDlYear(Number(e.target.value))}>{yearOptions(meta, dlYear).map((y) => <option key={y}>{y}</option>)}</select>
          </label>
          <label className="field inline"><span>Department</span>
            <select value={dlDept} onChange={(e) => setDlDept(Number(e.target.value))}>{meta.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          </label>
          <button className="btn" onClick={download} disabled={dlBusy}><Icon name="download" /> {dlBusy ? 'Preparing…' : 'Download .xlsx'}</button>
        </div>
        {dlError && <p className="error">{dlError}</p>}
      </section>

      {editable.length === 0 ? (
        <section className="card"><p className="muted"><Icon name="lock" size={14} /> Your account can view and download only.</p></section>
      ) : (
        <section className="card">
          <h2><Icon name="upload" /> 2. Upload your filled file</h2>
          <ul className="rules">
            <li>A row updates a work program only when its <strong>name matches the web exactly</strong> (capital letters and spaces inside the name count; spaces at the start or end are ignored).</li>
            <li>Empty cells leave the web value unchanged. Type <strong>0</strong> to set a value to zero.</li>
            <li>Nothing is saved until you check the preview and press <strong>Apply</strong>.</li>
          </ul>
          <label className="dropzone">
            <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
            <Icon name="upload" size={22} />
            <span>{fileName ? <strong>{fileName}</strong> : 'Choose an .xlsx file'}</span>
          </label>
          {parseError && <p className="error" role="alert">{parseError}</p>}

          {parsed && (
            <div className="stack">
              <p className="muted small">
                Sheet “{parsed.sheetName}” · {parsed.rows.length} work program rows · columns found: {parsed.columns.join(', ')}
              </p>
              {parsed.problems.length > 0 && (
                <ul className="warnings">{parsed.problems.slice(0, 10).map((p, i) => <li key={i}><Icon name="alert" size={14} /> Row {p.row}: {p.message} (ignored)</li>)}</ul>
              )}
              {deptNote && <p className="note">{deptNote}</p>}
              <div className="row wrap gap end-items">
                <label className="field inline"><span>Year</span>
                  <select value={upYear} onChange={(e) => setUpYear(Number(e.target.value))}>{yearOptions(meta, upYear).map((y) => <option key={y}>{y}</option>)}</select>
                </label>
                <label className="field inline"><span>Department</span>
                  <select value={upDept} onChange={(e) => setUpDept(Number(e.target.value))} disabled={editable.length === 1}>
                    {editable.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
                {me.role === 'admin' && (
                  <label className="check"><input type="checkbox" checked={addNew} onChange={(e) => setAddNew(e.target.checked)} /> Add unmatched rows as new work programs</label>
                )}
                <button className="btn primary" onClick={check} disabled={busy || !parsed.rows.length}>{busy && !plan ? 'Checking…' : 'Check file'}</button>
              </div>
              {!canEdit(upDept) && <p className="error">You can only upload for your own department.</p>}
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}

          {plan && (
            <div className="stack">
              <div className="summary">
                <span className="pill blue">{plan.matched.length} will be updated</span>
                {addNew && <span className="pill green">{plan.created.length} new</span>}
                <span className="pill grey">{plan.unchanged.length} unchanged</span>
                <span className={plan.unmatched.length ? 'pill orange' : 'pill grey'}>{plan.unmatched.length} not matched</span>
                <span className={plan.errors.length ? 'pill red' : 'pill grey'}>{plan.errors.length} with errors</span>
              </div>

              {plan.matched.length > 0 && (
                <PlanTable title={`Will be updated · ${deptName} ${upYear}`}>
                  {plan.matched.map((m) => (
                    <tr key={m.row}>
                      <td className="muted">{m.row}</td>
                      <td className="b wrap-text">{m.name}</td>
                      <td>
                        <ul className="changes">{m.changes.map((c) => <li key={c.field}>{c.label}: <span className="muted">{fmt(c.from)}</span> → <strong>{fmt(c.to)}</strong></li>)}</ul>
                        {m.warnings.map((w) => <div key={w} className="warn-text small"><Icon name="alert" size={12} /> {w}</div>)}
                      </td>
                    </tr>
                  ))}
                </PlanTable>
              )}
              {plan.created.length > 0 && (
                <PlanTable title="New work programs">
                  {plan.created.map((m) => (
                    <tr key={m.row}><td className="muted">{m.row}</td><td className="b wrap-text">{m.name}</td>
                      <td>{m.warnings.map((w) => <div key={w} className="warn-text small"><Icon name="alert" size={12} /> {w}</div>)}</td></tr>
                  ))}
                </PlanTable>
              )}
              {plan.unmatched.length > 0 && (
                <PlanTable title="Not matched — these rows will NOT be uploaded">
                  {plan.unmatched.map((m) => {
                    const s = suggestion(m.name);
                    return (
                      <tr key={m.row}><td className="muted">{m.row}</td><td className="b wrap-text">{m.name}</td>
                        <td className="small">{s ? <>Close match on the web: <strong>{s}</strong> — fix the name in the file to match exactly.</> : <span className="muted">No work program with this name in {deptName} {upYear}.{me.role === 'admin' ? ' Tick “Add unmatched rows” to create it.' : ' Ask the admin to add it first.'}</span>}</td></tr>
                    );
                  })}
                </PlanTable>
              )}
              {plan.errors.length > 0 && (
                <PlanTable title="Errors — these rows will be skipped">
                  {plan.errors.map((m, i) => <tr key={i}><td className="muted">{m.row}</td><td className="b wrap-text">{m.name}</td><td className="error-text small">{m.message}</td></tr>)}
                </PlanTable>
              )}
              <div className="row wrap gap end">
                <button className="btn" onClick={() => { setPlan(null); }}>Cancel</button>
                <button className="btn primary" onClick={apply} disabled={busy || !!nothingToDo}>
                  {busy ? 'Applying…' : nothingToDo ? 'Nothing to apply' : `Apply ${plan.matched.length} update${plan.matched.length === 1 ? '' : 's'}${plan.created.length ? ` + ${plan.created.length} new` : ''}`}
                </button>
              </div>
            </div>
          )}

          {done && (
            <p className="ok" role="status">
              Upload saved: {done.matched.length} updated{done.created.length ? `, ${done.created.length} added` : ''}. <Link to={`/departments/${upDept}`}>See {deptName}</Link>
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function PlanTable({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3>{title}</h3>
      <div className="table-wrap">
        <table className="table compact">
          <thead><tr><th style={{ width: 56 }}>Row</th><th style={{ width: '38%' }}>Work program</th><th>Details</th></tr></thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}
