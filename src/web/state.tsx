import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Me, Meta, TypeFilter } from '../shared/types';

interface AppState {
  me: Me;
  setMe: (m: Me | null) => void;
  meta: Meta;
  reloadMeta: () => Promise<void>;
  year: number;
  setYear: (y: number) => void;
  type: TypeFilter;
  setType: (t: TypeFilter) => void;
  canEdit: (departmentId: number) => boolean;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

export function AppProvider({ me, setMe, children }: { me: Me; setMe: (m: Me | null) => void; children: ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [year, setYear] = useState<number>(0);
  const [type, setType] = useState<TypeFilter>('ALL');
  const [error, setError] = useState('');

  const reloadMeta = async () => {
    const m = await api.get<Meta>('/api/meta');
    setMeta(m);
    setYear((y) => y || m.defaultYear);
  };

  useEffect(() => {
    reloadMeta().catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="center-page"><p className="error">{error}</p></div>;
  if (!meta || !year) return <div className="center-page"><p className="muted">Loading…</p></div>;

  const canEdit = (departmentId: number) => me.role === 'admin' || (me.role === 'editor' && me.departmentId === departmentId);
  return (
    <Ctx.Provider value={{ me, setMe, meta, reloadMeta, year, setYear, type, setType, canEdit }}>
      {children}
    </Ctx.Provider>
  );
}

/** All years that have data, plus the selected one and the current year, newest first. */
export function yearOptions(meta: Meta, selected: number): number[] {
  const now = new Date().getFullYear();
  const s = new Set([...meta.years, selected, now, now + 1]);
  return [...s].filter(Boolean).sort((a, b) => b - a);
}
