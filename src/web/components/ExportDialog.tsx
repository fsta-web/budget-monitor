import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../api';
import { useApp, yearOptions } from '../state';
import type { DashboardData, DepartmentSummary, TypeFilter } from '../../shared/types';
import type { SortKey } from '../report/pdf';
import { Icon } from './Icon';

export function ExportButton({ departmentIds, label = 'Export PDF' }: { departmentIds: number[]; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}><Icon name="download" /> {label}</button>
      {open && <ExportDialog initial={departmentIds} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExportDialog({ initial, onClose }: { initial: number[]; onClose: () => void }) {
  const { me, meta, year: curYear, type: curType } = useApp();
  const [year, setYear] = useState(curYear);
  const [type, setType] = useState<TypeFilter>(curType);
  const [depts, setDepts] = useState<number[]>(initial);
  const [overview, setOverview] = useState(true);
  const [table, setTable] = useState(true);
  const [monthly, setMonthly] = useState(false);
  const [sort, setSort] = useState<SortKey>('rkap');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { ref.current?.querySelector<HTMLElement>('select')?.focus(); }, []);

  const toggle = (id: number) => setDepts((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  const nothing = !depts.length || (!overview && !table && !monthly);

  const run = async () => {
    setBusy(true); setError('');
    try {
      const ids = meta.departments.map((d) => d.id).filter((id) => depts.includes(id)); // keep the usual department order
      const [summaries, field] = await Promise.all([
        Promise.all(ids.map((id) => api.get<DepartmentSummary>(`/api/departments/${id}/summary` + qs({ year, type })))),
        ids.length > 1 ? api.get<DashboardData>('/api/dashboard' + qs({ year, type })) : Promise.resolve(undefined),
      ]);
      const { createReport } = await import('../report/pdf');
      const { doc, fileName } = await createReport({
        fieldName: meta.field.name, year, type, printedBy: me.displayName, departments: summaries, field,
        include: { overview, table, monthly }, sort,
      });
      await api.post('/api/exports', { year, type, departments: summaries.map((s) => s.department.name), pages: [overview && 'overview', table && 'table', monthly && 'monthly'].filter(Boolean) });
      doc.save(fileName);
      onClose();
    } catch (e) {
      setError((e as Error).message || 'Could not create the PDF');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="export-title" ref={ref} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }}>
        <div className="row between">
          <h2 id="export-title">Export PDF report</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><Icon name="x" /></button>
        </div>
        <div className="grid2-fixed">
          <label className="field"><span>Budget year</span>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>{yearOptions(meta, year).map((y) => <option key={y} value={y}>{y}</option>)}</select>
          </label>
          <label className="field"><span>Type</span>
            <select value={type} onChange={(e) => setType(e.target.value as TypeFilter)}>
              <option value="ALL">OPEX + CAPEX</option><option value="OPEX">OPEX</option><option value="CAPEX">CAPEX</option>
            </select>
          </label>
        </div>
        <fieldset className="plain-set">
          <legend>Departments</legend>
          <div className="row wrap gap">
            {meta.departments.map((d) => (
              <label key={d.id} className={depts.includes(d.id) ? 'opt on' : 'opt'}>
                <input type="checkbox" checked={depts.includes(d.id)} onChange={() => toggle(d.id)} />
                <i className="dot" style={{ background: d.color }} />{d.name}
              </label>
            ))}
            <button type="button" className="link-button" onClick={() => setDepts(depts.length === meta.departments.length ? [] : meta.departments.map((d) => d.id))}>
              {depts.length === meta.departments.length ? 'Clear' : 'Select all'}
            </button>
          </div>
          <span className="muted small">Several departments make one PDF: a {meta.field.name} summary page first, then each department on new pages.</span>
        </fieldset>
        <fieldset className="plain-set">
          <legend>Pages for each department</legend>
          <label className="opt block"><input type="checkbox" checked={overview} onChange={(e) => setOverview(e.target.checked)} /><span><strong>Overview</strong> — totals, budget pie by work program, monthly chart, RKAP vs realization per year</span></label>
          <label className="opt block"><input type="checkbox" checked={table} onChange={(e) => setTable(e.target.checked)} /><span><strong>Work program table</strong> — RKAP, WP&amp;B, prognosis, realization, % of RKAP, remarks</span></label>
          <label className="opt block"><input type="checkbox" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} /><span><strong>Monthly realization table</strong> — Jan–Dec per work program</span></label>
        </fieldset>
        <div className="row wrap gap">
          <label className="field inline"><span>Sort rows by</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="rkap">RKAP, largest first</option><option value="name">Name, A–Z</option><option value="entered">Order entered</option>
            </select>
          </label>
          <span className="muted small grow r">A4 landscape · marked CONFIDENTIAL · your name and the time are printed on it</span>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row gap end modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn primary" onClick={run} disabled={busy || nothing}>{busy ? 'Creating PDF…' : 'Download PDF'}</button>
        </div>
      </div>
    </div>
  );
}
