import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, ApiError, qs } from '../api';
import { useApp, yearOptions } from '../state';
import { MONTHS, codeOf, type ScheduleData, type WorkProgram, type WorkProgramInput, type WpType } from '../../shared/types';
import { ScheduleEditor, scheduleFormFrom, type ScheduleForm } from '../components/SCurve';
import { ProjectsSection } from '../components/Projects';
import { isMonthKey } from '../../shared/scurve';
import { dateTime, pct, pctNum, usd0, usd2 } from '../format';
import { MoneyInput, TypeBadge, TypeChips, YearSelect } from '../components/Controls';
import { ProgressBar } from '../components/Charts';
import { Icon } from '../components/Icon';

type Form = WorkProgramInput;

const emptyForm = (year: number, departmentId: number): Form => ({
  departmentId, year, type: 'OPEX', name: '', glCode: null, wbsCode: null, rkap: 0, wpb: 0, prognosis: 0, months: Array(12).fill(null), remarks: '',
});

const toForm = (w: WorkProgram): Form => ({
  departmentId: w.departmentId, year: w.year, type: w.type, name: w.name, glCode: w.glCode, wbsCode: w.wbsCode, rkap: w.rkap, wpb: w.wpb,
  prognosis: w.prognosis, months: [...w.months], remarks: w.remarks,
});

export function WorkProgramsPage() {
  const { me, meta, year, setYear, type, setType, canEdit } = useApp();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('id') ? Number(params.get('id')) : null;
  const isNew = params.get('new') === '1';
  const [deptFilter, setDeptFilter] = useState<number | ''>(() => {
    const p = params.get('departmentId');
    if (p) return Number(p);
    return me.role === 'editor' && me.departmentId ? me.departmentId : '';
  });
  const [q, setQ] = useState('');
  const [newCount, setNewCount] = useState(0);
  const [flash, setFlash] = useState('');
  const [list, setList] = useState<WorkProgram[] | null>(null);
  const [listError, setListError] = useState('');

  const loadList = async () => {
    setListError('');
    try {
      setList(await api.get<WorkProgram[]>('/api/work-programs' + qs({ year, departmentId: deptFilter, type })));
    } catch (e) {
      setListError((e as Error).message);
    }
  };
  useEffect(() => { loadList(); }, [year, deptFilter, type]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (list ?? []).filter((w) => !s || w.name.toLowerCase().includes(s) || (w.glCode ?? '').toLowerCase().includes(s) || (w.wbsCode ?? '').toLowerCase().includes(s));
  }, [list, q]);

  const deptName = (id: number) => meta.departments.find((d) => d.id === id)?.name ?? '';
  const deptColor = (id: number) => meta.departments.find((d) => d.id === id)?.color ?? '#999';
  const editableDepts = meta.departments.filter((d) => canEdit(d.id));

  const select = (id: number | null, opts: { isNew?: boolean; flash?: string } = {}) => {
    setFlash(opts.flash ?? '');
    const p = new URLSearchParams();
    if (id) p.set('id', String(id));
    if (opts.isNew) p.set('new', '1');
    setParams(p);
  };

  const panelOpen = isNew || selectedId != null;
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSelected = useRef<number | null>(null);
  if (selectedId != null) lastSelected.current = selectedId;
  useEffect(() => {
    const id = selectedId ?? lastSelected.current;
    if (id == null || !list) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-wp="${id}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, list, panelOpen]);

  return (
    <div className={panelOpen ? 'wp-layout panel-open' : 'wp-layout'}>
      <section className="wp-list">
        <header className="row between wrap gap">
          <h1>Work programs</h1>
          {editableDepts.length > 0 && (
            <button className="btn primary" onClick={() => select(null, { isNew: true })}><Icon name="plus" /> New</button>
          )}
        </header>
        <div className="filters">
          <YearSelect value={year} onChange={setYear} label="Year" />
          <label className="field inline">
            <span>Department</span>
            <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value ? Number(e.target.value) : '')}>
              <option value="">All departments</option>
              {meta.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <TypeChips value={type} onChange={setType} />
          <input className="search grow" type="search" placeholder="Search name or GL…" aria-label="Search work programs" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {listError && <p className="error">{listError}</p>}
        {!list ? <p className="muted">Loading…</p> : (
          <>
            <p className="muted small">{shown.length} of {list.length} work programs · {year}</p>
            <div className="wp-scroll" ref={scrollRef}>
            <ul className="wp-items">
              {shown.map((w) => (
                <li key={w.id}>
                  <button data-wp={w.id} aria-current={w.id === selectedId ? 'true' : undefined} className={w.id === selectedId ? 'wp-item on' : 'wp-item'} onClick={() => select(w.id)}>
                    <span className="row between gap"><span className="b wrap-text">{w.name}</span><TypeBadge type={w.type} /></span>
                    <span className="muted small num">
                      <i className="dot sm" style={{ background: deptColor(w.departmentId) }} />{deptName(w.departmentId)}
                      {codeOf(w) ? ` · ${w.type === 'CAPEX' ? 'WBS' : 'GL'} ${codeOf(w)}` : ''} · {usd0(w.realization)} of {usd0(w.rkap)} · {pct(w.realization, w.rkap)}
                    </span>
                    <ProgressBar value={pctNum(w.realization, w.rkap)} color={deptColor(w.departmentId)} />
                  </button>
                </li>
              ))}
              {!shown.length && <li className="muted">No work programs found.</li>}
            </ul>
            </div>
          </>
        )}
      </section>

      {panelOpen && (
        <Editor
          key={isNew ? `new-${params.get('departmentId') ?? ''}-${newCount}` : selectedId}
          id={isNew ? null : selectedId}
          defaultDept={Number(params.get('departmentId')) || (deptFilter || editableDepts[0]?.id) || meta.departments[0].id}
          defaultYear={year}
          onClose={() => select(null)}
          onSaved={async (w, next) => {
            const order = shown.map((x) => x.id);
            await loadList();
            const msg = `Saved “${w.name}”`;
            if (next && isNew) { setNewCount((c) => c + 1); setFlash(msg); } // fresh empty form
            else if (next) {
              const n = order[order.indexOf(w.id) + 1];
              select(n ?? w.id, { flash: msg });
            } else select(w.id, { flash: 'Saved' });
          }}
          onDeleted={async () => { await loadList(); select(null); }}
          nextExists={selectedId != null && shown.findIndex((x) => x.id === selectedId) < shown.length - 1}
          flash={flash}
        />
      )}
    </div>
  );
}

function Editor({ id, defaultDept, defaultYear, onClose, onSaved, onDeleted, nextExists, flash }: {
  id: number | null; defaultDept: number; defaultYear: number; onClose: () => void;
  onSaved: (w: WorkProgram, next: boolean) => void; onDeleted: () => void; nextExists: boolean; flash: string;
}) {
  const { meta, canEdit } = useApp();
  const [orig, setOrig] = useState<WorkProgram | null>(null);
  const [form, setForm] = useState<Form | null>(id ? null : emptyForm(defaultYear, canEdit(defaultDept) ? defaultDept : meta.departments.find((d) => canEdit(d.id))?.id ?? defaultDept));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(flash);
  const [busy, setBusy] = useState(false);
  // CAPEX S-curve schedule
  const [sched, setSched] = useState<ScheduleData>({ schedule: null, cost: {}, budgetDefault: 0, linkedYears: [] });
  const [schedForm, setSchedForm] = useState<ScheduleForm>(scheduleFormFrom(null, defaultYear));
  const [schedDirty, setSchedDirty] = useState(false);

  useEffect(() => {
    if (!id) return;
    Promise.all([api.get<WorkProgram>(`/api/work-programs/${id}`), api.get<ScheduleData>(`/api/work-programs/${id}/schedule`)])
      .then(([w, d]) => { setOrig(w); setForm(toForm(w)); setSched(d); setSchedForm(scheduleFormFrom(d.schedule, w.year)); })
      .catch((e) => setError(e.message));
  }, [id]);

  if (!form) return <aside className="wp-panel"><p className="muted">{error || 'Loading…'}</p></aside>;

  const editable = id ? !!orig && canEdit(orig.departmentId) : canEdit(form.departmentId);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setForm({ ...form, [k]: v }); setSaved(''); };
  const setMonth = (i: number, v: number | null) => { const m = [...form.months]; m[i] = v; set('months', m); };
  const total = form.months.reduce<number>((a, b) => a + (b ?? 0), 0);
  const dirty = !orig || schedDirty || JSON.stringify(toForm(orig)) !== JSON.stringify({ ...form, name: form.name });
  const isCapex = form.type === 'CAPEX';
  // Cost line uses the realization typed in this form (not yet saved) for this budget year.
  const liveCost: Record<string, number> = { ...sched.cost };
  form.months.forEach((v, i) => { const k = `${form.year}-${String(i + 1).padStart(2, '0')}`; if (v == null) delete liveCost[k]; else liveCost[k] = v; });
  const liveBudgetDefault = Math.max(0, sched.budgetDefault - (orig && orig.year === form.year ? orig.rkap : 0) + form.rkap);
  // Project worklist: OPEX programs whose (saved) GL account has a worklist
  const projectsOn = !!orig && orig.type === 'OPEX' && !!meta.glAccounts.find((g) => g.code === orig.glCode && g.hasProjects);
  const onProjectMonths = (server: (number | null)[]) => {
    if (!orig) return;
    // apply the change the API made to each month, keeping any unsaved edits in the form
    const delta = server.map((v, i) => Math.round(((v ?? 0) - (orig.months[i] ?? 0)) * 100) / 100);
    setForm((f) => (f ? { ...f, months: f.months.map((v, i) => { if (!delta[i]) return v; const n = Math.round(((v ?? 0) + delta[i]) * 100) / 100; return n === 0 ? null : n; }) } : f));
    setOrig({ ...orig, months: server, realization: Math.round(server.reduce<number>((a, b) => a + (b ?? 0), 0) * 100) / 100 });
  };
  const scheduleValid = isMonthKey(schedForm.start) && isMonthKey(schedForm.finish) && schedForm.finish >= schedForm.start;
  const warnings: string[] = [];
  if (form.prognosis > form.rkap) warnings.push('Prognosis is above RKAP');
  if (total > form.rkap) warnings.push('Realization is above RKAP');
  if (form.wpb > form.rkap) warnings.push('WP&B is above RKAP');

  const save = async (next: boolean) => {
    setError(''); setBusy(true);
    try {
      if (isCapex && schedDirty && !scheduleValid) throw new ApiError(400, 'Fix the schedule months before saving');
      const body = { ...form, name: form.name.trim(), glCode: form.glCode?.trim() || null, wbsCode: form.wbsCode?.trim() || null };
      const w = id ? await api.put<WorkProgram>(`/api/work-programs/${id}`, body) : await api.post<WorkProgram>('/api/work-programs', body);
      if (w.type === 'CAPEX') {
        const d = schedDirty
          ? await api.put<ScheduleData>(`/api/work-programs/${w.id}/schedule`, schedForm)
          : await api.get<ScheduleData>(`/api/work-programs/${w.id}/schedule`);
        setSched(d);
        if (d.schedule) setSchedForm(scheduleFormFrom(d.schedule, w.year));
        setSchedDirty(false);
      }
      setOrig(w); setForm(toForm(w)); setSaved('Saved');
      onSaved(w, next);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save. Try again.');
    } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); save(false); };
  const remove = async () => {
    if (!id || !orig) return;
    if (!window.confirm(`Delete "${orig.name}"? This cannot be undone.`)) return;
    setBusy(true);
    try { await api.del(`/api/work-programs/${id}`); onDeleted(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const close = () => { if (editable && dirty && orig && !window.confirm('Discard your unsaved changes?')) return; onClose(); };

  return (
    <aside className="wp-panel" aria-label={id ? 'Edit work program' : 'New work program'}>
      <form onSubmit={submit}>
        <div className="row between gap">
          <h2>{id ? (editable ? 'Edit work program' : 'Work program') : 'New work program'}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </div>
        {!editable && id && <p className="note"><Icon name="lock" size={14} /> View only — you can edit your own department's work programs.</p>}
        <fieldset disabled={!editable || busy} className="plain">
          <div className="grid4">
            <label className="field"><span>Department</span>
              <select value={form.departmentId} onChange={(e) => set('departmentId', Number(e.target.value))}>
                {meta.departments.filter((d) => canEdit(d.id) || d.id === form.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Field</span><input value={meta.field.name} disabled /></label>
            <label className="field"><span>Budget year</span>
              <select value={form.year} onChange={(e) => set('year', Number(e.target.value))}>
                {yearOptions(meta, form.year).map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            <div className="field"><span>Type</span>
              <div className="seg" role="group" aria-label="Type">
                {(['OPEX', 'CAPEX'] as WpType[]).map((t) => (
                  <button key={t} type="button" aria-pressed={form.type === t} className={form.type === t ? `on ${t.toLowerCase()}` : ''} onClick={() => set('type', t)}>{t}</button>
                ))}
              </div>
            </div>
          </div>
          <div className="grid3">
            <label className="field span2"><span>Work program name</span>
              <input value={form.name} onChange={(e) => set('name', e.target.value)} required maxLength={300} />
              <small className="muted">Must match the spreadsheet exactly for uploads to update this program.</small>
            </label>
            {isCapex ? (
              <label className="field"><span>WBS number</span>
                <input value={form.wbsCode ?? ''} onChange={(e) => set('wbsCode', e.target.value || null)} maxLength={60} placeholder="WBS element" />
                <small className="muted">Same WBS on every year of a multi-year project.</small>
              </label>
            ) : (
              <label className="field"><span>GL account</span>
                <input list="gl-list" value={form.glCode ?? ''} onChange={(e) => set('glCode', e.target.value || null)} maxLength={40} placeholder="e.g. 6110-2010" />
                <datalist id="gl-list">{meta.glAccounts.filter((g) => g.active).map((g) => <option key={g.code} value={g.code}>{g.name}</option>)}</datalist>
              </label>
            )}
          </div>
          <div className="grid3">
            <label className="field"><span>RKAP (USD)</span><MoneyInput value={form.rkap} onChange={(v) => set('rkap', v ?? 0)} /></label>
            <label className="field"><span>WP&amp;B (USD)</span><MoneyInput value={form.wpb} onChange={(v) => set('wpb', v ?? 0)} /></label>
            <label className="field"><span>Prognosis, full year (USD)</span><MoneyInput value={form.prognosis} onChange={(v) => set('prognosis', v ?? 0)} /></label>
          </div>
          <fieldset className="months">
            <legend>Realization per month (USD)</legend>
            <div className="grid6">
              {MONTHS.map((m, i) => (
                <label className="field" key={m}><span>{m}</span>
                  <MoneyInput value={form.months[i]} onChange={(v) => setMonth(i, v)} placeholder="–" />
                </label>
              ))}
            </div>
            <div className="calc num">
              <span>Total <strong>{usd2(total)}</strong></span>
              <span>% of RKAP <strong>{pct(total, form.rkap)}</strong></span>
              <span>Remaining <strong>{usd2(form.rkap - total)}</strong></span>
            </div>
          </fieldset>
          <label className="field"><span>Remarks</span>
            <textarea rows={3} value={form.remarks} onChange={(e) => set('remarks', e.target.value)} maxLength={2000} />
          </label>
          {projectsOn && orig && (
            <ProjectsSection programId={orig.id} year={orig.year} rkap={orig.rkap} realization={orig.realization} editable={editable} onMonths={onProjectMonths} />
          )}
          {!isCapex && orig && !projectsOn && meta.glAccounts.find((g) => g.code === form.glCode && g.hasProjects) && (
            <p className="note">Save first: this GL account has a project worklist, which appears once the work program is saved with it.</p>
          )}
          {isCapex && (
            <ScheduleEditor
              value={schedForm}
              onChange={(v) => { setSchedForm(v); setSchedDirty(true); setSaved(''); }}
              cost={liveCost}
              budgetDefault={liveBudgetDefault}
              linkedYears={sched.linkedYears.length ? sched.linkedYears : [form.year]}
            />
          )}
        </fieldset>
        {warnings.length > 0 && <ul className="warnings">{warnings.map((w) => <li key={w}><Icon name="alert" size={14} /> {w}</li>)}</ul>}
        {error && <p className="error" role="alert">{error}</p>}
        {orig && <p className="muted small">Last changed {dateTime(orig.updatedAt)}{orig.updatedBy ? ` by ${orig.updatedBy}` : ''}</p>}
        {editable && (
          <div className="row wrap gap end">
            {id && <button type="button" className="btn danger-text" onClick={remove} disabled={busy}>Delete</button>}
            <span className="grow" />
            {saved && (!dirty || !id) && <span className="ok" role="status">{saved}</span>}
            <button type="button" className="btn" onClick={close} disabled={busy}>Cancel</button>
            {(nextExists || !id) && <button type="button" className="btn outline" disabled={busy || !form.name.trim()} onClick={() => save(true)}>{id ? 'Save & next' : 'Save & add another'}</button>}
            <button className="btn primary" disabled={busy || !form.name.trim()}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        )}
      </form>
    </aside>
  );
}
